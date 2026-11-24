import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { syncToWeb } from '@/lib/eshopSync';
import { normalizeOrderState } from '@/lib/orderStates';
import { newTrackingToken } from '@/lib/trackingToken';
import { schedulePolish } from '@/lib/customerTexts';

export async function GET() {
  try {
    const orders = await prisma.zakazka.findMany({
      include: { zakaznik: true },
      orderBy: { prijato_kdy: 'desc' },
    });
    return NextResponse.json(orders);
  } catch (error) {
    console.error('Error fetching orders:', error);
    return NextResponse.json({ error: 'Nepodařilo se načíst zakázky' }, { status: 500 });
  }
}

const INTERNAL_FLIP_CUSTOMER = 'Interní Flip';

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Číslo z formuláře: '' / undefined → fallback, nečíselný vstup → NaN (odmítne se). */
function money(v: unknown, fallback: number | null): number | null {
  if (v === undefined || v === null || v === '') return fallback;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.').replace(/\s/g, ''));
  return n;
}

function date(v: unknown, fallback: Date | null): Date | null {
  if (!v) return fallback;
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? fallback : d;
}

const tgJson = (v: unknown): string | null =>
  !v ? null : typeof v === 'string' ? v : JSON.stringify(v);

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 });
  }

  try {
    const znacka = str(body.znacka);
    if (!znacka) return NextResponse.json({ error: 'Značka je povinná' }, { status: 400 });

    const existingCustomerId = Number(body.zakaznik_id);
    const hasExistingCustomer = Number.isInteger(existingCustomerId) && existingCustomerId > 0;
    const customerName = str(body.zakaznik_jmeno);
    if (!hasExistingCustomer && !customerName) {
      return NextResponse.json({ error: 'Chybí zákazník' }, { status: 400 });
    }

    const stav = body.stav === undefined ? 'Přijato' : normalizeOrderState(body.stav);
    if (!stav) return NextResponse.json({ error: `Neznámý stav „${String(body.stav)}"` }, { status: 400 });

    // Stejné pravidlo jako při úpravě: prodat jde jen to, co bylo na prodej.
    if (stav === 'Prodano') return NextResponse.json({ error: 'Nová zakázka nemůže být rovnou prodaná. Založte ji, přepněte na „Na prodej“ a potom na „Prodáno“.' }, { status: 409 });

    const cenaOdhad = money(body.cena_odhad, null);
    const cenaPrace = money(body.cena_prace, 0);
    const naklady = money(body.naklady_ostatni, 0);
    for (const [label, n] of [['Odhad ceny', cenaOdhad], ['Cena práce', cenaPrace], ['Ostatní náklady', naklady]] as const) {
      if (n !== null && (!Number.isFinite(n) || n < 0)) {
        return NextResponse.json({ error: `${label} musí být nezáporné číslo` }, { status: 400 });
      }
    }

    // Zákazník + zakázka atomicky: při chybě nevznikne osiřelý zákazník.
    const order = await prisma.$transaction(async (tx) => {
      let zakaznikId = existingCustomerId;
      if (hasExistingCustomer) {
        const exists = await tx.zakaznik.findUnique({ where: { id: existingCustomerId }, select: { id: true } });
        if (!exists) throw new Error('CUSTOMER_NOT_FOUND');
      } else if (customerName === INTERNAL_FLIP_CUSTOMER) {
        // Všechny interní flipy patří jednomu systémovému „zákazníkovi" — ne nový záznam pro každé hodinky.
        const internal = await tx.zakaznik.findFirst({ where: { jmeno: INTERNAL_FLIP_CUSTOMER }, orderBy: { id: 'asc' } })
          ?? await tx.zakaznik.create({ data: { jmeno: INTERNAL_FLIP_CUSTOMER } });
        zakaznikId = internal.id;
      } else {
        const created = await tx.zakaznik.create({
          data: {
            jmeno: customerName!,
            email: str(body.zakaznik_email),
            telefon: str(body.zakaznik_telefon),
            ig_handle: str(body.zakaznik_ig),
          },
        });
        zakaznikId = created.id;
      }

      return tx.zakazka.create({
        data: {
          zakaznik_id: zakaznikId,
          znacka,
          model: str(body.model),
          typ_zakazky: body.typ_zakazky === 'Flip' ? 'Flip' : 'Oprava',
          stav,
          diagnostika: str(body.diagnostika),
          cena_odhad: cenaOdhad,
          prijato_kdy: date(body.prijato_kdy, new Date())!,
          deadline: date(body.deadline, null),

          kalibr: str(body.kalibr),
          material_pouzdra: str(body.material_pouzdra),
          serial_number: str(body.serial_number),

          chybejici_dily: str(body.chybejici_dily),
          audit_vlasecnice: Boolean(body.audit_vlasecnice),
          audit_vrypy: Boolean(body.audit_vrypy),
          audit_cifernik: Boolean(body.audit_cifernik),
          audit_sklo: Boolean(body.audit_sklo),
          audit_lumi: Boolean(body.audit_lumi),
          audit_jine: str(body.audit_jine),

          prisl_tah: Boolean(body.prisl_tah),
          prisl_kuze: Boolean(body.prisl_kuze),
          prisl_pryz: Boolean(body.prisl_pryz),
          prisl_spona: Boolean(body.prisl_spona),
          prisl_box: Boolean(body.prisl_box),
          prisl_papiry: Boolean(body.prisl_papiry),
          prisl_nic: Boolean(body.prisl_nic),
          prisl_jine: str(body.prisl_jine),

          timegrapher_in: tgJson(body.timegrapher_in),
          timegrapher_out: tgJson(body.timegrapher_out),

          cena_prace: cenaPrace,
          naklady_ostatni: naklady,
          eshop_publikovano: Boolean(body.eshop_publikovano),
          eshop_publikovano_kdy: stav === 'Na prodej' ? new Date() : null,
          eshop_vybrane: Boolean(body.eshop_vybrane),
          eshop_popis_cs: str(body.eshop_popis_cs),
          eshop_popis_en: str(body.eshop_popis_en),
          eshop_cifernik_cs: str(body.eshop_cifernik_cs),
          eshop_cifernik_en: str(body.eshop_cifernik_en),
          eshop_kondice_cs: str(body.eshop_kondice_cs),
          eshop_kondice_en: str(body.eshop_kondice_en),
          eshop_velikost: str(body.eshop_velikost),
          // Token zákaznické stránky jen pro servis (u Flipu se nevytváří)
          trackingToken: (body.typ_zakazky === 'Flip' || body.typZakazky === 'Flip') ? null : newTrackingToken(),
        },
        include: { zakaznik: true, dily: { include: { dil: true } } },
      });
    });

    syncToWeb().catch((e) => console.warn('[SYNC] E-shop & tracking sync failed gracefully:', e));

    // Texty pro zákazníka v pěkné češtině (Gemini, na pozadí, neblokuje)
    schedulePolish(order.id);

    return NextResponse.json(order, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === 'CUSTOMER_NOT_FOUND') {
      return NextResponse.json({ error: 'Vybraný zákazník neexistuje' }, { status: 400 });
    }
    console.error('Error creating order:', error);
    return NextResponse.json({ error: 'Založení zakázky selhalo' }, { status: 500 });
  }
}
