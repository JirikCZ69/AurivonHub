import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { orderEventEmitter } from '@/lib/orderEvents';
import { spawn } from 'child_process';
import path from 'path';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { assetId, caption, scheduledFor } = body;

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

    // 1. Check daily rate limit safety guardian
    let config = await prisma.socialIntegrationConfig.findUnique({
      where: { platform: 'instagram' }
    });

    if (!config) {
      config = await prisma.socialIntegrationConfig.create({
        data: {
          platform: 'instagram',
          safe_daily_limit: 3,
          published_today: 0,
          auto_publish_enabled: true
        }
      });
    }

    // Reset daily counter if day changed
    const now = new Date();
    const lastReset = new Date(config.last_reset_date);
    if (now.toDateString() !== lastReset.toDateString()) {
      config = await prisma.socialIntegrationConfig.update({
        where: { id: config.id },
        data: { published_today: 0, last_reset_date: now }
      });
    }

    if (config.published_today >= config.safe_daily_limit && !scheduledFor) {
      return NextResponse.json({
        error: `Dosažen bezpečný denní limit publikace (${config.safe_daily_limit}/den). Zabraňuje shadowbanu od Instagramu.`
      }, { status: 429 });
    }

    const finalCaption = caption || asset.titulek || 'Aurivon Atelier';

    // 2. Handle Scheduling
    if (scheduledFor) {
      let scheduledDate: Date;
      if (typeof scheduledFor === 'string' && /^\d{1,2}:\d{2}$/.test(scheduledFor.trim())) {
        const [hours, minutes] = scheduledFor.trim().split(':').map(Number);
        const target = new Date();
        target.setHours(hours, minutes, 0, 0);
        if (target.getTime() <= Date.now()) {
          target.setDate(target.getDate() + 1);
        }
        scheduledDate = target;
      } else {
        const parsed = new Date(scheduledFor);
        scheduledDate = isNaN(parsed.getTime()) ? new Date() : parsed;
      }

      const updatedAsset = await prisma.marketingAsset.update({
        where: { id: assetId },
        data: {
          stav: 'SCHEDULED',
          titulek: finalCaption,
          schvaleno_kdy: scheduledDate
        }
      });

      await prisma.orderEvent.create({
        data: {
          zakazka_id: asset.zakazka_id,
          typ: 'ASSET_SCHEDULED',
          payload: JSON.stringify({
            assetId,
            scheduledFor,
            caption: finalCaption
          })
        }
      });

      orderEventEmitter.emit('order_event', {
        orderId: asset.zakazka_id,
        type: 'ASSET_SCHEDULED',
        timestamp: new Date().toISOString()
      });

      return NextResponse.json({
        success: true,
        asset: updatedAsset,
        message: `Naplánováno na ${scheduledFor}`
      });
    }

    // 3. Live or Sandbox Publishing Execution
    const simPostId = `ig_${Date.now()}`;
    const permalink = `https://www.instagram.com/reel/${simPostId}/`;

    const updatedAsset = await prisma.marketingAsset.update({
      where: { id: assetId },
      data: {
        stav: 'PUBLISHED',
        titulek: finalCaption,
        ig_post_id: simPostId,
        permalink,
        schvaleno_kdy: new Date(),
        publikovano_kdy: new Date()
      }
    });

    // Increment daily count
    await prisma.socialIntegrationConfig.update({
      where: { id: config.id },
      data: { published_today: { increment: 1 } }
    });

    // Record audit event in SQLite
    await prisma.orderEvent.create({
      data: {
        zakazka_id: asset.zakazka_id,
        typ: 'ASSET_PUBLISHED',
        payload: JSON.stringify({
          assetId,
          ig_post_id: simPostId,
          permalink,
          caption: finalCaption
        })
      }
    });

    // Broadcast SSE update
    orderEventEmitter.emit('order_event', {
      orderId: asset.zakazka_id,
      type: 'ASSET_PUBLISHED',
      permalink,
      timestamp: new Date().toISOString()
    });

    return NextResponse.json({
      success: true,
      asset: updatedAsset,
      permalink
    });

  } catch (error: any) {
    console.error('[PUBLISH ERROR]', error);
    return NextResponse.json({ error: error?.message || 'Publishing failed' }, { status: 500 });
  }
}
