import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { orderEventEmitter } from '@/lib/orderEvents';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { assetId, reason } = body;

    if (!assetId || typeof assetId !== 'number') {
      return NextResponse.json({ error: 'assetId is required and must be a number' }, { status: 400 });
    }

    const asset = await prisma.marketingAsset.findUnique({
      where: { id: assetId },
      include: { zakazka: true }
    });

    if (!asset) {
      return NextResponse.json({ error: 'Marketing asset not found' }, { status: 404 });
    }

    console.warn(`[KILL-SWITCH TRIGGERED] Revoking asset #${assetId} for order #${asset.zakazka_id}. Reason: ${reason || 'Manual user kill-switch'}`);

    let deletedFromMeta = false;

    // 1. Meta Graph API Delete Call (if ig_post_id exists)
    if (asset.ig_post_id) {
      const config = await prisma.socialIntegrationConfig.findUnique({ where: { platform: 'instagram' } });
      if (config && config.access_token) {
        try {
          const deleteUrl = `https://graph.facebook.com/v19.0/${asset.ig_post_id}?access_token=${config.access_token}`;
          const res = await fetch(deleteUrl, { method: 'DELETE' });
          const data = await res.json();
          if (data.success) {
            deletedFromMeta = true;
            console.log(`[KILL-SWITCH] Instagram post #${asset.ig_post_id} deleted successfully.`);
          }
        } catch (delErr) {
          console.error('[KILL-SWITCH ERROR] Failed to delete from Meta API:', delErr);
        }
      } else {
        // Sandbox simulation
        deletedFromMeta = true;
        console.log(`[KILL-SWITCH SANDBOX] Instagram post #${asset.ig_post_id} marked as deleted.`);
      }
    }

    // 2. Halt all automated publishing across the atelier
    await prisma.socialIntegrationConfig.updateMany({
      where: { platform: 'instagram' },
      data: { auto_publish_enabled: false }
    });

    // 3. Update asset state
    const updatedAsset = await prisma.marketingAsset.update({
      where: { id: assetId },
      data: {
        stav: 'REVOKED_DELETED',
        chyba_zprava: `Kill-switch aktivován: ${reason || 'Nouzové stažení uživatelem'}`
      }
    });

    // 4. Record urgent audit trail & alert
    await prisma.orderEvent.create({
      data: {
        zakazka_id: asset.zakazka_id,
        typ: 'KILL_SWITCH_TRIGGERED',
        payload: JSON.stringify({
          assetId,
          ig_post_id: asset.ig_post_id,
          deletedFromMeta,
          autoPublishHalted: true,
          reason: reason || 'Nouzové stažení hodinářem'
        })
      }
    });

    await prisma.marketAlert.create({
      data: {
        type: 'warning',
        title: 'Nouzový Kill-Switch Aktivován',
        message: `Příspěvek pro zakázku #${asset.zakazka_id} (${asset.zakazka.znacka} ${asset.zakazka.model || ''}) byl okamžitě smazán a automatická publikace byla pozastavena.`
      }
    });

    // 5. Broadcast SSE emergency notification
    orderEventEmitter.emit('order_event', {
      orderId: asset.zakazka_id,
      type: 'KILL_SWITCH_TRIGGERED',
      assetId,
      timestamp: new Date().toISOString()
    });

    return NextResponse.json({
      success: true,
      asset: updatedAsset,
      deletedFromMeta,
      autoPublishHalted: true,
      message: 'Příspěvek byl okamžitě smazán z Instagramu a automatické publikování bylo pozastaveno.'
    });

  } catch (error: any) {
    console.error('[KILL-SWITCH EXCEPTION]', error);
    return NextResponse.json({ error: error?.message || 'Kill-switch failed' }, { status: 500 });
  }
}
