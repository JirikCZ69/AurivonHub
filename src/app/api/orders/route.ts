import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { syncToWeb } from '@/lib/eshopSync';
import crypto from 'crypto';

export async function GET() {
  try {
    const orders = await prisma.zakazka.findMany({
      include: {
        zakaznik: true,
      },
      orderBy: {
        prijato_kdy: 'desc',
      },
    });
    return NextResponse.json(orders);
  } catch (error) {
    console.error('Error fetching orders:', error);
    return NextResponse.json({ error: 'Failed to fetch orders' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    
    // Auto-create Zakaznik if not provided but name is there
    let finalZakaznikId = body.zakaznik_id ? parseInt(body.zakaznik_id) : null;
    if (finalZakaznikId !== null && isNaN(finalZakaznikId)) {
      finalZakaznikId = null;
    }
    
    if (!finalZakaznikId && body.zakaznik_jmeno) {
      const newZakaznik = await prisma.zakaznik.create({
        data: {
          jmeno: body.zakaznik_jmeno,
          email: body.zakaznik_email || null,
          telefon: body.zakaznik_telefon || null,
          ig_handle: body.zakaznik_ig || null,
        }
      });
      finalZakaznikId = newZakaznik.id;
    }

    if (!finalZakaznikId) {
      return NextResponse.json({ error: 'Chybí zákazník' }, { status: 400 });
    }

    if (!body.znacka || typeof body.znacka !== 'string' || body.znacka.trim() === '') {
      return NextResponse.json({ error: 'Značka je povinná' }, { status: 400 });
    }

    const order = await prisma.zakazka.create({
      data: {
        zakaznik_id: finalZakaznikId,
        znacka: body.znacka || '',
        model: body.model || null, typ_zakazky: body.typ_zakazky || "Oprava",
        stav: body.stav || 'Prijato',
        diagnostika: body.diagnostika || null,
        cena_odhad: body.cena_odhad !== undefined && body.cena_odhad !== '' ? parseFloat(body.cena_odhad) : null,
        prijato_kdy: body.prijato_kdy ? new Date(body.prijato_kdy) : new Date(),
        deadline: body.deadline ? new Date(body.deadline) : null,
        dokonceno_kdy: body.dokonceno_kdy ? new Date(body.dokonceno_kdy) : null,
        
        // Technická specifikace
        kalibr: body.kalibr || null,
        material_pouzdra: body.material_pouzdra || null,
        
        // Vstupní audit
        chybejici_dily: body.chybejici_dily || null, audit_vlasecnice: Boolean(body.audit_vlasecnice),
        audit_vrypy: Boolean(body.audit_vrypy),
        audit_cifernik: Boolean(body.audit_cifernik),
        audit_sklo: Boolean(body.audit_sklo),
        audit_lumi: Boolean(body.audit_lumi),
        audit_jine: body.audit_jine || null,
        
        // Příslušenství
        prisl_tah: Boolean(body.prisl_tah),
        prisl_kuze: Boolean(body.prisl_kuze),
        prisl_pryz: Boolean(body.prisl_pryz),
        prisl_spona: Boolean(body.prisl_spona),
        prisl_box: Boolean(body.prisl_box),
        prisl_papiry: Boolean(body.prisl_papiry),
        prisl_nic: Boolean(body.prisl_nic),
        prisl_jine: body.prisl_jine || null,
        
        // Timegrapher
        timegrapher_in: body.timegrapher_in ? (typeof body.timegrapher_in === 'string' ? body.timegrapher_in : JSON.stringify(body.timegrapher_in)) : null,
        timegrapher_out: body.timegrapher_out ? (typeof body.timegrapher_out === 'string' ? body.timegrapher_out : JSON.stringify(body.timegrapher_out)) : null,
        
        // Finance
        cena_prace: body.cena_prace !== undefined && body.cena_prace !== '' ? parseFloat(body.cena_prace) : 0,
        naklady_ostatni: body.naklady_ostatni !== undefined && body.naklady_ostatni !== '' ? parseFloat(body.naklady_ostatni) : 0,
        eshop_publikovano: Boolean(body.eshop_publikovano),
        eshop_vybrane: Boolean(body.eshop_vybrane),
        eshop_popis_cs: body.eshop_popis_cs || null,
        eshop_popis_en: body.eshop_popis_en || null,
        eshop_cifernik_cs: body.eshop_cifernik_cs || null,
        eshop_cifernik_en: body.eshop_cifernik_en || null,
        eshop_kondice_cs: body.eshop_kondice_cs || null,
        eshop_kondice_en: body.eshop_kondice_en || null,
        eshop_velikost: body.eshop_velikost || null,
        serial_number: body.serial_number || null,
        trackingToken: crypto.randomBytes(8).toString('hex'),
      },
      include: {
        zakaznik: true,
        dily: {
          include: {
            dil: true
          }
        }
      }
    });
    
    try {
      if (order.stav === 'Na prodej' || order.stav === 'Prodáno' || order.stav === 'Prodano') {
        if (order.stav === 'Na prodej') {
          await prisma.zakazka.update({ where: { id: order.id }, data: { eshop_publikovano_kdy: new Date() }});
        }
        await syncToWeb();
      }
    } catch (syncErr) {
      console.warn('[SYNC] E-shop sync failed gracefully (order still saved):', syncErr);
    }
    
    return NextResponse.json(order, { status: 201 });
  } catch (error) {
    console.error('Error creating order:', error);
    return NextResponse.json({ error: 'Failed to create order' }, { status: 500 });
  }
}
